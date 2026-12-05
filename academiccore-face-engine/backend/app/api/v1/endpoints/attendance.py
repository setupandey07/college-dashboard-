from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile, status
from fastapi.concurrency import run_in_threadpool

from app.config.settings import Settings, get_settings
from app.core.exceptions import AppError
from app.schemas.attendance import (
    AttendanceDetectedFaceSchema,
    AttendancePhotoAnalyzeResponse,
    AttendanceRosterReadinessResponse,
    AttendanceRosterStudentSchema,
    AttendanceRosterSummarySchema,
)
from app.schemas.face import BoundingBoxSchema, MatchCandidateSchema, ThresholdConfigSchema
from app.schemas.group_photo import FaceQualitySchema
from app.security.audit import emit_security_audit_event
from app.security.auth import AuthenticatedUser
from app.security.rbac import require_permissions
from app.services.attendance_roster_service import AuthorizedAttendanceRoster
from app.services.engine_registry import EngineServices, get_engine_services
from app.utils.image_io import read_and_validate_upload

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/attendance", tags=["Faculty Attendance Integration"])


def _to_roster_summary_schema(roster: AuthorizedAttendanceRoster) -> AttendanceRosterSummarySchema:
    return AttendanceRosterSummarySchema(
        total_students=roster.summary.total_students,
        enrolled_consented_count=roster.summary.enrolled_consented_count,
        not_enrolled_count=roster.summary.not_enrolled_count,
        withdrawn_count=roster.summary.withdrawn_count,
    )


def _to_roster_student_schemas(roster: AuthorizedAttendanceRoster) -> list[AttendanceRosterStudentSchema]:
    return [
        AttendanceRosterStudentSchema(
            student_id=entry.identity.student_id,
            student_doc_id=entry.identity.student_doc_id,
            roll_number=entry.identity.roll_number,
            display_label=entry.identity.display_label,
            department_id=entry.identity.department_id,
            section_id=entry.identity.section_id,
            semester=entry.identity.semester,
            biometric_status=entry.biometric_status,
            consent_status=entry.consent_status,
            eligible_for_matching=entry.eligible_for_matching,
        )
        for entry in roster.entries
    ]


@router.get(
    "/roster-readiness",
    response_model=AttendanceRosterReadinessResponse,
    summary="Get Authorized Subject/Section Biometric Consent & Enrollment Readiness",
    description=(
        "Verifies faculty assignment to the exact subject, department, section, and semester, "
        "and returns non-biometric biometric consent readiness for the authoritative class roster."
    ),
)
async def get_attendance_roster_readiness(
    request: Request,
    department_id: str = Query(..., min_length=1),
    section_id: str = Query(..., min_length=1),
    subject_id: str = Query(..., min_length=1),
    semester: int | None = Query(default=None),
    user: AuthenticatedUser = Depends(require_permissions("group:analyze", "enrollment:read")),
    services: EngineServices = Depends(get_engine_services),
) -> AttendanceRosterReadinessResponse:
    authorized_roster = await run_in_threadpool(
        services.attendance_roster.resolve_authorized_roster,
        user=user,
        department_id=department_id,
        section_id=section_id,
        subject_id=subject_id,
        semester=semester,
        endpoint=request.url.path,
    )
    emit_security_audit_event(
        event_type="ATTENDANCE_ROSTER_READ",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
        department_id=authorized_roster.subject.department_id,
        section_id=authorized_roster.subject.section_id,
        reason=(
            f"subject={authorized_roster.subject.subject_code} "
            f"total={authorized_roster.summary.total_students} "
            f"consented={authorized_roster.summary.enrolled_consented_count}"
        ),
    )
    return AttendanceRosterReadinessResponse(
        subject_id=authorized_roster.subject.subject_id,
        subject_code=authorized_roster.subject.subject_code,
        subject_name=authorized_roster.subject.subject_name,
        department_id=authorized_roster.subject.department_id,
        section_id=authorized_roster.subject.section_id,
        semester=authorized_roster.subject.semester,
        roster_summary=_to_roster_summary_schema(authorized_roster),
        students=_to_roster_student_schemas(authorized_roster),
        raw_vectors_exposed=False,
        attendance_marked=False,
    )


@router.post(
    "/analyze-photo",
    response_model=AttendancePhotoAnalyzeResponse,
    summary="Analyze Classroom Photo Strictly Against Authorized Consented Section Roster",
    description=(
        "Verifies faculty assignment against Firestore subjects, resolves active eligible consented "
        "students strictly for the target subject/department/section/semester, selectively decrypts ONLY "
        "those templates, analyzes the classroom photograph strictly in memory, and returns review-ready "
        "MATCHED/UNCERTAIN/UNKNOWN results without retaining photos or saving attendance."
    ),
)
async def analyze_attendance_photo(
    request: Request,
    file: UploadFile = File(...),
    department_id: str = Form(..., min_length=1),
    section_id: str = Form(..., min_length=1),
    subject_id: str = Form(..., min_length=1),
    semester: int | None = Form(default=None),
    use_tiling: bool = Form(default=True),
    tile_width: int | None = Form(default=None),
    tile_height: int | None = Form(default=None),
    overlap_ratio: float | None = Form(default=None),
    max_image_side: int | None = Form(default=None),
    score_threshold: float | None = Form(default=None),
    iou_threshold: float | None = Form(default=None),
    top_k: int = Form(default=3),
    user: AuthenticatedUser = Depends(require_permissions("group:analyze", "enrollment:read")),
    settings: Settings = Depends(get_settings),
    services: EngineServices = Depends(get_engine_services),
) -> AttendancePhotoAnalyzeResponse:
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

    authorized_roster = await run_in_threadpool(
        services.attendance_roster.resolve_authorized_roster,
        user=user,
        department_id=department_id,
        section_id=section_id,
        subject_id=subject_id,
        semester=semester,
        endpoint=request.url.path,
    )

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
                department_id=authorized_roster.subject.department_id,
                section_id=authorized_roster.subject.section_id,
            )
            raise

    image_bgr = await read_and_validate_upload(
        file,
        settings.group_max_upload_size_bytes,
        min_dimension=settings.min_image_dimension,
        max_dimension=settings.max_image_dimension,
        max_pixels=settings.max_image_pixels,
    )

    # Phase C: Selectively decrypt ONLY consented active students belonging to this exact roster
    scoped_refs = await run_in_threadpool(
        services.attendance_roster.load_consented_references,
        authorized_roster,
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
            scoped_references=scoped_refs,
            include_synthetic_test_enrollments=False,
        )

    emit_security_audit_event(
        event_type="ATTENDANCE_PHOTO_ANALYZED",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
        department_id=authorized_roster.subject.department_id,
        section_id=authorized_roster.subject.section_id,
        reason=(
            f"subject={authorized_roster.subject.subject_code} "
            f"faces={analysis.unique_detected_faces} "
            f"consented={authorized_roster.summary.enrolled_consented_count}"
        ),
    )

    matched_student_ids: list[str] = []
    seen_matched: set[str] = set()
    face_items: list[AttendanceDetectedFaceSchema] = []

    for face in analysis.faces:
        resolved_ident = None
        if (
            face.match_status == "MATCHED"
            and not face.duplicate_conflict
            and face.candidate_student_id
        ):
            resolved_ident = authorized_roster.roster_by_student_id.get(face.candidate_student_id)
            if resolved_ident is not None and resolved_ident.student_id not in seen_matched:
                seen_matched.add(resolved_ident.student_id)
                matched_student_ids.append(resolved_ident.student_id)

        face_items.append(
            AttendanceDetectedFaceSchema(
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
                candidate_student_id=resolved_ident.student_id if resolved_ident else None,
                candidate_student_doc_id=resolved_ident.student_doc_id if resolved_ident else None,
                candidate_roll_number=resolved_ident.roll_number if resolved_ident else None,
                candidate_display_label=resolved_ident.display_label if resolved_ident else None,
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
        )

    logger.info(
        "Attendance photo analyzed: processing_id=%s subject=%s section=%s faces=%d matched=%d duration_ms=%.2f",
        analysis.processing_id,
        authorized_roster.subject.subject_code,
        authorized_roster.subject.section_id,
        analysis.unique_detected_faces,
        len(matched_student_ids),
        analysis.processing_ms,
    )

    return AttendancePhotoAnalyzeResponse(
        processing_id=analysis.processing_id,
        subject_id=authorized_roster.subject.subject_id,
        subject_code=authorized_roster.subject.subject_code,
        subject_name=authorized_roster.subject.subject_name,
        department_id=authorized_roster.subject.department_id,
        section_id=authorized_roster.subject.section_id,
        semester=authorized_roster.subject.semester,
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
        roster_summary=_to_roster_summary_schema(authorized_roster),
        matched_student_ids=matched_student_ids,
        roster=_to_roster_student_schemas(authorized_roster),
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
        raw_photos_retained=False,
    )
