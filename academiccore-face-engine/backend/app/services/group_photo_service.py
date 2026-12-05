from __future__ import annotations

import time
from collections.abc import Sequence, Set as AbstractSet
from dataclasses import dataclass
from uuid import uuid4

import numpy as np
from fastapi import status

from app.core.exceptions import AppError
from app.repositories.encrypted_biometric_repository import EncryptedBiometricRepository
from app.repositories.test_enrollment_repository import TestEnrollmentRepository
from app.services.duplicate_suppression_service import (
    DuplicateSuppressionService,
    SuppressedDetection,
    TileDetectionCandidate,
)
from app.services.face_detection_service import FaceDetectionService
from app.services.face_embedding_service import FaceEmbeddingService
from app.services.face_matching_service import (
    EnrolledReference,
    FaceMatchingService,
    FaceMatchResult,
    MatchCandidate,
    MatchStatus,
)
from app.services.face_quality_service import FaceQualityReport, FaceQualityService
from app.services.identity_directory_service import IdentityDirectoryProvider
from app.services.image_tiling_service import ImageTilingService


@dataclass(frozen=True, slots=True)
class GroupAnalyzedFace:
    """Single unique face entry combining detection, tiling provenance, quality, and matching."""

    face_index: int
    bbox: tuple[float, float, float, float]
    detector_score: float
    landmarks: tuple[
        tuple[float, float],
        tuple[float, float],
        tuple[float, float],
        tuple[float, float],
        tuple[float, float],
    ]
    primary_tile_id: str
    source_tile_ids: list[str]
    suppressed_duplicates: int
    quality: FaceQualityReport
    match_status: MatchStatus
    candidate_student_id: str | None
    similarity_score: float | None
    duplicate_conflict: bool
    match_reason: str
    candidates: list[MatchCandidate]
    is_calibrated_probability: bool = False


@dataclass(frozen=True, slots=True)
class GroupPhotoAnalysisResult:
    """Structured result for full-image or tiled group-photo processing."""

    processing_id: str
    image_width: int
    image_height: int
    working_width: int
    working_height: int
    was_resized: bool
    tiling_enabled: bool
    tile_count: int
    total_detected_faces: int
    unique_detected_faces: int
    duplicate_detections_removed: int
    enrolled_roster_count: int
    faces: list[GroupAnalyzedFace]
    stage_timings_ms: dict[str, float]
    processing_ms: float


class GroupPhotoService:
    """Modular group-photo detection, duplicate suppression, quality, and SFace matching service."""

    def __init__(
        self,
        detection_service: FaceDetectionService,
        tiling_service: ImageTilingService,
        suppression_service: DuplicateSuppressionService,
        quality_service: FaceQualityService,
        embedding_service: FaceEmbeddingService,
        matching_service: FaceMatchingService,
        enrollment_repository: TestEnrollmentRepository,
        biometric_vault: EncryptedBiometricRepository | None = None,
        identity_directory: IdentityDirectoryProvider | None = None,
        max_faces_per_photo: int = 250,
    ) -> None:
        self._detection = detection_service
        self._tiling = tiling_service
        self._suppression = suppression_service
        self._quality = quality_service
        self._embedding = embedding_service
        self._matching = matching_service
        self._enrollments = enrollment_repository
        self._vault = biometric_vault
        self._identity_directory = identity_directory
        self._max_faces_per_photo = int(max_faces_per_photo)

    def analyze(
        self,
        image_bgr: np.ndarray,
        *,
        use_tiling: bool = True,
        tile_width: int | None = None,
        tile_height: int | None = None,
        overlap_ratio: float | None = None,
        max_image_side: int | None = None,
        score_threshold: float | None = None,
        iou_threshold: float | None = None,
        top_k: int = 3,
        department_id: str | None = None,
        section_id: str | None = None,
        allowed_student_ids: AbstractSet[str] | None = None,
        scoped_references: Sequence[EnrolledReference] | None = None,
        include_synthetic_test_enrollments: bool = True,
    ) -> GroupPhotoAnalysisResult:
        """Analyze a classroom/group photo completely in memory and return structured non-PII results."""
        started = time.perf_counter()
        processing_id = f"grp_{uuid4().hex[:16]}"

        # Stage 1: Prepare working canvas (zero-copy unless resize requested)
        t0 = time.perf_counter()
        working_bgr, transform = self._tiling.prepare_working_image(
            image_bgr, max_image_side=max_image_side
        )
        if use_tiling:
            tiles = self._tiling.build_tiles(
                working_bgr,
                tile_width=tile_width,
                tile_height=tile_height,
                overlap_ratio=overlap_ratio,
            )
        else:
            tiles = self._tiling.build_tiles(
                working_bgr,
                tile_width=max(64, transform.working_width),
                tile_height=max(64, transform.working_height),
                overlap_ratio=0.0,
            )
        tiling_ms = (time.perf_counter() - t0) * 1000.0

        # Stage 2: Detect across tiles (or single full frame) and map coordinates back to original image
        t0 = time.perf_counter()
        raw_candidates: list[TileDetectionCandidate] = []
        for tile in tiles:
            det_res = self._detection.detect_faces(tile.image_view, score_threshold=score_threshold)
            for face in det_res.faces:
                orig_bbox, orig_landmarks = self._tiling.map_detection_to_original(
                    face, tile, transform
                )
                clipped = use_tiling and self._tiling.is_clipped_at_interior_seam(face, tile)
                raw_candidates.append(
                    TileDetectionCandidate(
                        bbox=orig_bbox,
                        detector_score=face.detector_score,
                        landmarks=orig_landmarks,
                        tile_id=tile.tile_id,
                        clipped_at_tile_seam=clipped,
                    )
                )
        detection_ms = (time.perf_counter() - t0) * 1000.0

        # Stage 3: Cross-tile IoU + seam duplicate suppression
        t0 = time.perf_counter()
        unique_faces, removed_duplicates = self._suppression.suppress(
            raw_candidates, iou_threshold=iou_threshold
        )
        suppression_ms = (time.perf_counter() - t0) * 1000.0

        if len(unique_faces) > self._max_faces_per_photo:
            raise AppError(
                f"Detected {len(unique_faces)} faces, exceeding safety limit of {self._max_faces_per_photo} faces per photo.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="TOO_MANY_FACES_DETECTED",
            )

        # Stage 4: Quality assessment on original image & Stage 5: SFace embeddings for non-UNUSABLE crops
        quality_ms_acc = 0.0
        embedding_ms_acc = 0.0
        quality_by_idx: dict[int, FaceQualityReport] = {}
        embeddable_vectors: list[tuple[int, np.ndarray]] = []
        face_by_idx: dict[int, SuppressedDetection] = {}

        for face in unique_faces:
            face_by_idx[face.face_index] = face

            tq = time.perf_counter()
            quality_report, aligned_crop = self._quality.assess_face(
                image_bgr, face.bbox, face.landmarks
            )
            quality_ms_acc += (time.perf_counter() - tq) * 1000.0
            quality_by_idx[face.face_index] = quality_report

            if aligned_crop is not None and quality_report.category != "UNUSABLE":
                te = time.perf_counter()
                vec = self._embedding.extract_embedding(aligned_crop)
                embedding_ms_acc += (time.perf_counter() - te) * 1000.0
                embeddable_vectors.append((face.face_index, vec))

        # Stage 6: 1:N cosine matching strictly scoped to authorized consented references
        tm = time.perf_counter()
        if scoped_references is not None:
            enrolled_refs = list(scoped_references)
        else:
            enrolled_refs: list[EnrolledReference] = []
            if include_synthetic_test_enrollments:
                enrolled_refs.extend(self._enrollments.list_references())
            if self._vault is not None and (
                self._vault.has_key_configured() or self._vault.has_any_vault_records()
            ):
                if allowed_student_ids is not None and not allowed_student_ids:
                    # Empty authorized roster -> zero vault decryption
                    pass
                else:
                    labels = (
                        {i.student_id: i.display_label for i in self._identity_directory.list_identities()}
                        if self._identity_directory
                        else None
                    )
                    enrolled_refs.extend(
                        self._vault.list_active_references(
                            label_lookup=labels,
                            allowed_student_ids=allowed_student_ids,
                            department_id=department_id,
                            section_id=section_id,
                        )
                    )
        match_results = self._matching.match_batch(embeddable_vectors, enrolled_refs, top_k=top_k)
        matching_ms = (time.perf_counter() - tm) * 1000.0

        match_by_idx: dict[int, FaceMatchResult] = {res.face_index: res for res in match_results}

        analyzed_faces: list[GroupAnalyzedFace] = []
        for face in unique_faces:
            q = quality_by_idx[face.face_index]
            match_res = match_by_idx.get(face.face_index)
            if match_res is not None:
                m_status = match_res.status
                cand_id = match_res.matched_student_id
                sim = match_res.similarity_score
                dup_conflict = match_res.duplicate_conflict
                m_reason = match_res.status_reason
                cands = match_res.candidates
            else:
                m_status = "UNKNOWN"
                cand_id = None
                sim = None
                dup_conflict = False
                m_reason = "Face quality rated UNUSABLE; embedding extraction skipped."
                cands = []

            analyzed_faces.append(
                GroupAnalyzedFace(
                    face_index=face.face_index,
                    bbox=face.bbox,
                    detector_score=face.detector_score,
                    landmarks=face.landmarks,
                    primary_tile_id=face.primary_tile_id,
                    source_tile_ids=face.source_tile_ids,
                    suppressed_duplicates=face.suppressed_duplicates,
                    quality=q,
                    match_status=m_status,
                    candidate_student_id=cand_id,
                    similarity_score=sim,
                    duplicate_conflict=dup_conflict,
                    match_reason=m_reason,
                    candidates=cands,
                    is_calibrated_probability=False,
                )
            )

        total_ms = (time.perf_counter() - started) * 1000.0
        stage_timings = {
            "tiling_ms": round(tiling_ms, 2),
            "detection_ms": round(detection_ms, 2),
            "suppression_ms": round(suppression_ms, 2),
            "quality_ms": round(quality_ms_acc, 2),
            "embedding_ms": round(embedding_ms_acc, 2),
            "matching_ms": round(matching_ms, 2),
        }

        return GroupPhotoAnalysisResult(
            processing_id=processing_id,
            image_width=transform.original_width,
            image_height=transform.original_height,
            working_width=transform.working_width,
            working_height=transform.working_height,
            was_resized=transform.was_resized,
            tiling_enabled=use_tiling,
            tile_count=len(tiles),
            total_detected_faces=len(raw_candidates),
            unique_detected_faces=len(unique_faces),
            duplicate_detections_removed=removed_duplicates,
            enrolled_roster_count=len(enrolled_refs),
            faces=analyzed_faces,
            stage_timings_ms=stage_timings,
            processing_ms=round(total_ms, 2),
        )
