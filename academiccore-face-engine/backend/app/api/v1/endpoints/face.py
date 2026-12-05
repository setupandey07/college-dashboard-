from __future__ import annotations

import logging
import time

import numpy as np
from fastapi import APIRouter, Depends, File, Form, Request, UploadFile, status
from fastapi.concurrency import run_in_threadpool

from app.config.settings import Settings, get_settings
from app.core.exceptions import AppError
from app.schemas.face import (
    BoundingBoxSchema,
    DetectedFaceResponse,
    EmbeddingMetadataItem,
    FaceDetectResponse,
    FaceEmbeddingResponse,
    FaceMatchItemSchema,
    FaceMatchResponse,
    Landmarks5PointSchema,
    MatchCandidateSchema,
    Point2DSchema,
    ThresholdConfigSchema,
)
from app.security.audit import emit_security_audit_event
from app.security.auth import (
    AuthenticatedUser,
    normalize_department_code,
    normalize_section_code,
)
from app.security.rbac import enforce_scope_access, require_permissions
from app.services.engine_registry import EngineServices, get_engine_services
from app.services.face_detection_service import DetectedFace
from app.services.face_matching_service import EnrolledReference
from app.services.identity_directory_service import filter_section_identities
from app.utils.image_io import read_and_validate_upload

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/face", tags=["Face Engine"])


def _to_bbox_schema(face: DetectedFace) -> BoundingBoxSchema:
    x, y, w, h = face.bbox
    return BoundingBoxSchema(
        x=round(x, 2),
        y=round(y, 2),
        w=round(w, 2),
        h=round(h, 2),
    )


def _to_landmarks_schema(face: DetectedFace) -> Landmarks5PointSchema:
    re, le, nt, rm, lm = face.landmarks
    return Landmarks5PointSchema(
        right_eye=Point2DSchema(x=round(re[0], 2), y=round(re[1], 2)),
        left_eye=Point2DSchema(x=round(le[0], 2), y=round(le[1], 2)),
        nose_tip=Point2DSchema(x=round(nt[0], 2), y=round(nt[1], 2)),
        right_mouth=Point2DSchema(x=round(rm[0], 2), y=round(rm[1], 2)),
        left_mouth=Point2DSchema(x=round(lm[0], 2), y=round(lm[1], 2)),
    )


def _enforce_face_guard(
    *,
    request: Request,
    user: AuthenticatedUser,
    settings: Settings,
    services: EngineServices,
    section_id: str | None = None,
    department_id: str | None = None,
    subject_id: str | None = None,
) -> None:
    enforce_scope_access(
        user=user,
        endpoint=request.url.path,
        section_id=section_id,
        department_id=department_id,
        subject_id=subject_id,
    )
    if settings.rate_limit_enabled:
        try:
            services.rate_limiter.check_and_consume(
                f"face:{user.user_id}",
                settings.rate_limit_requests_per_minute,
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


@router.post(
    "/detect",
    response_model=FaceDetectResponse,
    summary="Detect Faces (YuNet)",
    description="Validates uploaded image and runs OpenCV YuNet face detection + 5-point landmark extraction.",
)
async def detect_faces(
    request: Request,
    file: UploadFile = File(...),
    score_threshold: float | None = Form(default=None),
    section_id: str | None = Form(default=None),
    department_id: str | None = Form(default=None),
    subject_id: str | None = Form(default=None),
    user: AuthenticatedUser = Depends(require_permissions("face:detect")),
    settings: Settings = Depends(get_settings),
    services: EngineServices = Depends(get_engine_services),
) -> FaceDetectResponse:
    _enforce_face_guard(
        request=request,
        user=user,
        settings=settings,
        services=services,
        section_id=section_id,
        department_id=department_id,
        subject_id=subject_id,
    )
    started = time.perf_counter()
    image_bgr = await read_and_validate_upload(
        file,
        settings.max_upload_size_bytes,
        min_dimension=settings.min_image_dimension,
        max_dimension=settings.max_image_dimension,
        max_pixels=settings.max_image_pixels,
    )
    detection = await run_in_threadpool(
        services.detection.detect_faces, image_bgr, score_threshold
    )
    elapsed_ms = (time.perf_counter() - started) * 1000.0

    logger.info(
        "Face detect completed: width=%d height=%d faces=%d duration_ms=%.2f",
        detection.image_width,
        detection.image_height,
        len(detection.faces),
        elapsed_ms,
    )

    return FaceDetectResponse(
        image_width=detection.image_width,
        image_height=detection.image_height,
        face_count=len(detection.faces),
        faces=[
            DetectedFaceResponse(
                face_index=face.face_index,
                bbox=_to_bbox_schema(face),
                detector_score=round(face.detector_score, 6),
                landmarks=_to_landmarks_schema(face),
            )
            for face in detection.faces
        ],
        processing_ms=round(elapsed_ms, 2),
        model="face_detection_yunet_2026may",
    )


def _run_embedding_pipeline(
    image_bgr: np.ndarray,
    settings: Settings,
    services: EngineServices,
):
    detection = services.detection.detect_faces(image_bgr)
    items: list[EmbeddingMetadataItem] = []
    for face in detection.faces:
        aligned = services.alignment.align_face(image_bgr, face.landmarks)
        vector = services.embedding.extract_embedding(aligned)
        items.append(
            EmbeddingMetadataItem(
                face_index=face.face_index,
                bbox=_to_bbox_schema(face),
                detector_score=round(face.detector_score, 6),
                embedding_dim=int(vector.shape[0]),
                l2_norm=round(float(np.linalg.norm(vector)), 6),
                normalized=True,
                model_id="face_recognition_sface_2021dec",
                execution_provider=settings.onnx_execution_provider,
                alignment_size=[112, 112],
            )
        )
    return detection, items


@router.post(
    "/embedding",
    response_model=FaceEmbeddingResponse,
    summary="Extract SFace Embedding Metadata",
    description=(
        "Detects faces, runs 5-point affine alignment (112x112), and computes 128-D SFace embeddings "
        "on CPU via ONNX Runtime. Raw vectors are never returned or logged."
    ),
)
async def extract_face_embeddings(
    request: Request,
    file: UploadFile = File(...),
    section_id: str | None = Form(default=None),
    department_id: str | None = Form(default=None),
    subject_id: str | None = Form(default=None),
    user: AuthenticatedUser = Depends(require_permissions("face:embedding")),
    settings: Settings = Depends(get_settings),
    services: EngineServices = Depends(get_engine_services),
) -> FaceEmbeddingResponse:
    _enforce_face_guard(
        request=request,
        user=user,
        settings=settings,
        services=services,
        section_id=section_id,
        department_id=department_id,
        subject_id=subject_id,
    )
    started = time.perf_counter()
    image_bgr = await read_and_validate_upload(
        file,
        settings.max_upload_size_bytes,
        min_dimension=settings.min_image_dimension,
        max_dimension=settings.max_image_dimension,
        max_pixels=settings.max_image_pixels,
    )
    detection, items = await run_in_threadpool(_run_embedding_pipeline, image_bgr, settings, services)

    elapsed_ms = (time.perf_counter() - started) * 1000.0
    logger.info(
        "Face embedding completed: faces=%d duration_ms=%.2f",
        len(items),
        elapsed_ms,
    )

    return FaceEmbeddingResponse(
        image_width=detection.image_width,
        image_height=detection.image_height,
        face_count=len(items),
        embeddings=items,
        processing_ms=round(elapsed_ms, 2),
        raw_vectors_exposed=False,
    )


def _run_match_pipeline(
    image_bgr: np.ndarray,
    top_k: int,
    services: EngineServices,
    *,
    department_id: str | None = None,
    section_id: str | None = None,
    allowed_student_ids: frozenset[str] | None = None,
    include_synthetic: bool = True,
):
    detection = services.detection.detect_faces(image_bgr)
    face_embeddings: list[tuple[int, np.ndarray]] = []
    face_by_index = {face.face_index: face for face in detection.faces}
    for face in detection.faces:
        aligned = services.alignment.align_face(image_bgr, face.landmarks)
        vector = services.embedding.extract_embedding(aligned)
        face_embeddings.append((face.face_index, vector))

    enrolled: list[EnrolledReference] = []
    if include_synthetic:
        enrolled.extend(services.test_enrollments.list_references())
    if services.biometric_vault.has_key_configured() or services.biometric_vault.has_any_vault_records():
        if allowed_student_ids is None or allowed_student_ids:
            labels = {i.student_id: i.display_label for i in services.identity_directory.list_identities()}
            enrolled.extend(
                services.biometric_vault.list_active_references(
                    label_lookup=labels,
                    allowed_student_ids=allowed_student_ids,
                    department_id=department_id,
                    section_id=section_id,
                )
            )
    results = services.matching.match_batch(face_embeddings, enrolled, top_k=top_k)
    return detection, face_by_index, enrolled, results


@router.post(
    "/match",
    response_model=FaceMatchResponse,
    summary="Match Detected Faces Against Synthetic Test Enrollments",
    description=(
        "Detects faces, aligns each to 112x112, computes SFace 128-D embeddings, and matches against "
        "active synthetic test enrollments using cosine similarity with MATCHED/UNCERTAIN/UNKNOWN tiers "
        "and 1-to-1 duplicate prevention."
    ),
)
async def match_faces(
    request: Request,
    file: UploadFile = File(...),
    top_k: int = Form(default=3),
    section_id: str | None = Form(default=None),
    department_id: str | None = Form(default=None),
    subject_id: str | None = Form(default=None),
    user: AuthenticatedUser = Depends(require_permissions("face:match")),
    settings: Settings = Depends(get_settings),
    services: EngineServices = Depends(get_engine_services),
) -> FaceMatchResponse:
    _enforce_face_guard(
        request=request,
        user=user,
        settings=settings,
        services=services,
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
        scoped_identities = filter_section_identities(
            services.identity_directory.list_identities(),
            department_id=norm_dept,
            section_id=norm_sec,
            allow_synthetic=False,
        )
        allowed_student_ids = frozenset(ident.student_id for ident in scoped_identities)

    if top_k < 1 or top_k > 10:
        raise AppError(
            "top_k must be between 1 and 10.",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_code="INVALID_TOP_K",
        )

    started = time.perf_counter()
    image_bgr = await read_and_validate_upload(
        file,
        settings.max_upload_size_bytes,
        min_dimension=settings.min_image_dimension,
        max_dimension=settings.max_image_dimension,
        max_pixels=settings.max_image_pixels,
    )
    detection, face_by_index, enrolled, results = await run_in_threadpool(
        _run_match_pipeline,
        image_bgr,
        top_k,
        services,
        department_id=norm_dept or None,
        section_id=norm_sec or None,
        allowed_student_ids=allowed_student_ids,
        include_synthetic=include_synthetic,
    )

    match_items: list[FaceMatchItemSchema] = []
    for res in results:
        face = face_by_index[res.face_index]
        match_items.append(
            FaceMatchItemSchema(
                face_index=res.face_index,
                bbox=_to_bbox_schema(face),
                detector_score=round(face.detector_score, 6),
                status=res.status,
                matched_student_id=res.matched_student_id,
                similarity_score=(
                    round(res.similarity_score, 6) if res.similarity_score is not None else None
                ),
                is_calibrated_probability=False,
                duplicate_conflict=res.duplicate_conflict,
                status_reason=res.status_reason,
                candidates=[
                    MatchCandidateSchema(
                        student_id=cand.student_id,
                        label=cand.label,
                        similarity=round(cand.similarity, 6),
                    )
                    for cand in res.candidates
                ],
            )
        )

    elapsed_ms = (time.perf_counter() - started) * 1000.0
    logger.info(
        "Face match completed: faces=%d enrolled=%d duration_ms=%.2f",
        len(match_items),
        len(enrolled),
        elapsed_ms,
    )

    return FaceMatchResponse(
        image_width=detection.image_width,
        image_height=detection.image_height,
        face_count=len(match_items),
        enrolled_count=len(enrolled),
        matches=match_items,
        thresholds=ThresholdConfigSchema(
            high=settings.match_threshold_high,
            low=settings.match_threshold_low,
            margin_min=settings.match_margin_min,
            is_calibrated_probability=False,
        ),
        processing_ms=round(elapsed_ms, 2),
    )
