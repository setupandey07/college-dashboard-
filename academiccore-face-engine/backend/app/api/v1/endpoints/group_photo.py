from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile, status
from fastapi.concurrency import run_in_threadpool

from app.config.settings import Settings, get_settings
from app.core.exceptions import AppError
from app.schemas.face import BoundingBoxSchema, MatchCandidateSchema, ThresholdConfigSchema
from app.schemas.group_photo import (
    FaceQualitySchema,
    GroupDetectedFaceSchema,
    GroupPhotoAnalyzeResponse,
)
from app.security.audit import emit_security_audit_event
from app.security.auth import (
    AuthenticatedUser,
    normalize_department_code,
    normalize_section_code,
)
from app.security.rbac import enforce_scope_access, require_permissions
from app.services.engine_registry import EngineServices, get_engine_services
from app.services.identity_directory_service import filter_section_identities
from app.utils.image_io import read_and_validate_upload

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/group-photo", tags=["Group Photo"])


@router.post(
    "/analyze",
    response_model=GroupPhotoAnalyzeResponse,
    summary="Analyze Classroom Group Photograph",
    description=(
        "Decodes an uploaded high-resolution classroom photograph strictly in memory, runs overlapping "
        "YuNet tiled detection with cross-tile IoU suppression, evaluates measurable face quality, "
        "and computes 128-D SFace matching against synthetic/consented test enrollments without storing "
        "photos, exposing raw embeddings, or marking attendance."
    ),
)
async def analyze_group_photo(
    request: Request,
    file: UploadFile = File(...),
    section_id: str | None = Form(default=None),
    department_id: str | None = Form(default=None),
    subject_id: str | None = Form(default=None),
    use_tiling: bool = Form(default=True),
    tile_width: int | None = Form(default=None),
    tile_height: int | None = Form(default=None),
    overlap_ratio: float | None = Form(default=None),
    max_image_side: int | None = Form(default=None),
    score_threshold: float | None = Form(default=None),
    iou_threshold: float | None = Form(default=None),
    top_k: int = Form(default=3),
    user: AuthenticatedUser = Depends(require_permissions("group:analyze")),
    settings: Settings = Depends(get_settings),
    services: EngineServices = Depends(get_engine_services),
) -> GroupPhotoAnalyzeResponse:
    enforce_scope_access(
        user=user,
        endpoint=request.url.path,
        section_id=section_id,
        department_id=department_id,
        subject_id=subject_id,
    )
    norm_dept = normalize_department_code(department_id) or (
        normalize_department_code(user.department_id) if user.role != "ADMIN" else ""
    )
    norm_sec = normalize_section_code(section_id)
    allowed_student_ids: frozenset[str] | None = None
    include_synthetic = settings.auth_mode != "firebase" and settings.environment == "development"

    if settings.auth_mode == "firebase":
        if not norm_dept or norm_dept == "UNASSIGNED" or not norm_sec or norm_sec == "ALL":
            raise AppError(
                "Concrete department_id and section_id are required in Firebase mode.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_ATTENDANCE_SCOPE",
            )
        if user.role in ("FACULTY", "LAB_ASSISTANT") and not (subject_id and subject_id.strip()):
            raise AppError(
                "subject_id is required for faculty and lab assistant group photo analysis.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_ATTENDANCE_SCOPE",
            )
        scoped_identities = filter_section_identities(
            services.identity_directory.list_identities(),
            department_id=norm_dept,
            section_id=norm_sec,
            allow_synthetic=False,
        )
        allowed_student_ids = frozenset(ident.student_id for ident in scoped_identities)
    elif user.role in ("FACULTY", "LAB_ASSISTANT", "HOD") and not norm_sec and user.assigned_section_ids:
        non_all_secs = [normalize_section_code(s) for s in user.assigned_section_ids if normalize_section_code(s) != "ALL"]
        if len(non_all_secs) == 1:
            norm_sec = non_all_secs[0]
    if settings.rate_limit_enabled:
        try:
            services.rate_limiter.check_and_consume(
                f"group:{user.user_id}",
                settings.group_rate_limit_requests_per_minute,
            )
        except AppError:
            emit_security_audit_event(
                event_type="RATE_LIMIT_EXCEEDED",
                outcome="RATE_LIMITED",
                endpoint=request.url.path,
                actor_user_id=user.user_id,
                actor_role=user.role,
                section_id=section_id,
                department_id=department_id,
            )
            raise

    emit_security_audit_event(
        event_type="BIOMETRIC_ENDPOINT_ACCESS",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
        section_id=section_id,
        department_id=department_id,
    )
    if top_k < 1 or top_k > 10:
        raise AppError(
            "top_k must be between 1 and 10.",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_code="INVALID_TOP_K",
        )
    if max_image_side is not None and not (320 <= max_image_side <= settings.max_image_dimension):
        raise AppError(
            f"max_image_side must be between 320 and {settings.max_image_dimension}.",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_code="INVALID_TILING_CONFIG",
        )

    image_bgr = await read_and_validate_upload(
        file,
        settings.group_max_upload_size_bytes,
        min_dimension=settings.min_image_dimension,
        max_dimension=settings.max_image_dimension,
        max_pixels=settings.max_image_pixels,
    )

    async with services.group_concurrency_semaphore:
        analysis = await run_in_threadpool(
            services.group_photo.analyze,
            image_bgr,
            use_tiling=use_tiling,
            tile_width=tile_width,
            tile_height=tile_height,
            overlap_ratio=overlap_ratio,
            max_image_side=max_image_side,
            score_threshold=score_threshold,
            iou_threshold=iou_threshold,
            top_k=top_k,
            department_id=norm_dept or None,
            section_id=norm_sec or None,
            allowed_student_ids=allowed_student_ids,
            include_synthetic_test_enrollments=include_synthetic,
        )

    logger.info(
        "Group photo analyze completed: processing_id=%s width=%d height=%d tiles=%d raw=%d unique=%d removed=%d duration_ms=%.2f",
        analysis.processing_id,
        analysis.image_width,
        analysis.image_height,
        analysis.tile_count,
        analysis.total_detected_faces,
        analysis.unique_detected_faces,
        analysis.duplicate_detections_removed,
        analysis.processing_ms,
    )

    face_items = [
        GroupDetectedFaceSchema(
            face_index=face.face_index,
            bbox=BoundingBoxSchema(
                x=round(face.bbox[0], 2),
                y=round(face.bbox[1], 2),
                w=round(face.bbox[2], 2),
                h=round(face.bbox[3], 2),
            ),
            detector_score=round(face.detector_score, 6),
            primary_tile_id=face.primary_tile_id,
            source_tile_ids=face.source_tile_ids,
            suppressed_duplicates=face.suppressed_duplicates,
            quality=FaceQualitySchema(
                category=face.quality.category,
                bbox_width=face.quality.bbox_width,
                bbox_height=face.quality.bbox_height,
                min_side_px=face.quality.min_side_px,
                blur_score=face.quality.blur_score,
                brightness_mean=face.quality.brightness_mean,
                landmarks_valid=face.quality.landmarks_valid,
                crop_within_bounds=face.quality.crop_within_bounds,
                alignment_success=face.quality.alignment_success,
                reasons=face.quality.reasons,
                guarantees_recognition_accuracy=False,
            ),
            match_status=face.match_status,
            candidate_student_id=face.candidate_student_id,
            similarity_score=(
                round(face.similarity_score, 6) if face.similarity_score is not None else None
            ),
            is_calibrated_probability=False,
            duplicate_conflict=face.duplicate_conflict,
            match_reason=face.match_reason,
            candidates=[
                MatchCandidateSchema(
                    student_id=cand.student_id,
                    label=cand.label,
                    similarity=round(cand.similarity, 6),
                )
                for cand in face.candidates
            ],
        )
        for face in analysis.faces
    ]

    return GroupPhotoAnalyzeResponse(
        processing_id=analysis.processing_id,
        image_width=analysis.image_width,
        image_height=analysis.image_height,
        working_width=analysis.working_width,
        working_height=analysis.working_height,
        was_resized=analysis.was_resized,
        tiling_enabled=analysis.tiling_enabled,
        tile_count=analysis.tile_count,
        total_detected_faces=analysis.total_detected_faces,
        unique_detected_faces=analysis.unique_detected_faces,
        duplicate_detections_removed=analysis.duplicate_detections_removed,
        enrolled_roster_count=analysis.enrolled_roster_count,
        faces=face_items,
        thresholds=ThresholdConfigSchema(
            high=settings.match_threshold_high,
            low=settings.match_threshold_low,
            margin_min=settings.match_margin_min,
            is_calibrated_probability=False,
        ),
        stage_timings_ms=analysis.stage_timings_ms,
        processing_ms=analysis.processing_ms,
        raw_vectors_exposed=False,
        attendance_marked=False,
    )
