from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from app.config.settings import get_settings
from app.core.exceptions import AppError
from app.services.face_alignment_service import FaceAlignmentService
from app.services.face_detection_service import FaceDetectionService
from app.services.face_embedding_service import FaceEmbeddingService
from app.services.face_matching_service import (
    EnrolledReference,
    FaceMatchingService,
    cosine_similarity,
)
from tests.fixtures.synthetic_faces import make_synthetic_face_a, make_synthetic_face_b


def _extract_face_embedding(image_bgr: np.ndarray) -> np.ndarray:
    settings = get_settings()
    detector = FaceDetectionService(
        model_path=settings.yunet_model_path,
        expected_sha256=settings.yunet_expected_sha256,
        verify_checksum=True,
        score_threshold=0.5,
    )
    aligner = FaceAlignmentService()
    embedder = FaceEmbeddingService(
        model_path=settings.sface_model_path,
        expected_sha256=settings.sface_expected_sha256,
        verify_checksum=True,
        execution_provider=settings.onnx_execution_provider,
    )
    det = detector.detect_faces(image_bgr)
    assert len(det.faces) >= 1
    aligned = aligner.align_face(image_bgr, det.faces[0].landmarks)
    return embedder.extract_embedding(aligned)


def test_embedding_service_rejects_missing_model(tmp_path: Path) -> None:
    embedder = FaceEmbeddingService(model_path=tmp_path / "missing_sface.onnx")
    aligned = np.zeros((112, 112, 3), dtype=np.uint8)
    with pytest.raises(AppError) as exc_info:
        embedder.extract_embedding(aligned)
    assert exc_info.value.error_code == "MODEL_NOT_FOUND"
    assert exc_info.value.status_code == 503


def test_sface_embedding_is_128d_normalized_finite_and_deterministic() -> None:
    settings = get_settings()
    detector = FaceDetectionService(
        model_path=settings.yunet_model_path,
        expected_sha256=settings.yunet_expected_sha256,
        verify_checksum=True,
    )
    aligner = FaceAlignmentService()
    embedder = FaceEmbeddingService(
        model_path=settings.sface_model_path,
        expected_sha256=settings.sface_expected_sha256,
        verify_checksum=True,
        execution_provider="CPUExecutionProvider",
    )

    img_a = make_synthetic_face_a()
    det = detector.detect_faces(img_a)
    aligned = aligner.align_face(img_a, det.faces[0].landmarks)

    vec_1 = embedder.extract_embedding(aligned)
    vec_2 = embedder.extract_embedding(aligned)

    assert "CPUExecutionProvider" in embedder.active_providers
    assert vec_1.shape == (128,)
    assert np.all(np.isfinite(vec_1))
    assert float(np.linalg.norm(vec_1)) == pytest.approx(1.0, abs=1e-5)
    assert cosine_similarity(vec_1, vec_2) == pytest.approx(1.0, abs=1e-6)
    assert np.allclose(vec_1, vec_2, atol=1e-6)


def test_cosine_similarity_self_vs_different_synthetic_face() -> None:
    emb_a = _extract_face_embedding(make_synthetic_face_a())
    emb_b = _extract_face_embedding(make_synthetic_face_b())

    same_score = cosine_similarity(emb_a, emb_a)
    diff_score = cosine_similarity(emb_a, emb_b)

    assert same_score == pytest.approx(1.0, abs=1e-6)
    assert diff_score < same_score


def test_matching_tiers_matched_uncertain_unknown_and_margin() -> None:
    matcher = FaceMatchingService(threshold_high=0.50, threshold_low=0.32, margin_min=0.05)

    basis_0 = np.zeros(128, dtype=np.float32)
    basis_0[0] = 1.0
    basis_1 = np.zeros(128, dtype=np.float32)
    basis_1[1] = 1.0

    # Unit vector with dot=0.60 against basis_0 -> MATCHED
    query_matched = np.zeros(128, dtype=np.float32)
    query_matched[0] = 0.60
    query_matched[2] = float(np.sqrt(1.0 - 0.60**2))

    # Unit vector with dot=0.40 against basis_0 -> UNCERTAIN (in [0.32, 0.50))
    query_uncertain_band = np.zeros(128, dtype=np.float32)
    query_uncertain_band[0] = 0.40
    query_uncertain_band[2] = float(np.sqrt(1.0 - 0.40**2))

    # Unit vector with dot=0.10 against basis_0 -> UNKNOWN (< 0.32)
    query_unknown = np.zeros(128, dtype=np.float32)
    query_unknown[0] = 0.10
    query_unknown[2] = float(np.sqrt(1.0 - 0.10**2))

    refs = [EnrolledReference(student_id="SYNTH-001", embedding=basis_0, label="Synth 1")]

    res_matched = matcher.match_batch([(0, query_matched)], refs)
    assert res_matched[0].status == "MATCHED"
    assert res_matched[0].matched_student_id == "SYNTH-001"
    assert res_matched[0].is_calibrated_probability is False

    res_uncertain = matcher.match_batch([(0, query_uncertain_band)], refs)
    assert res_uncertain[0].status == "UNCERTAIN"
    assert res_uncertain[0].matched_student_id is None

    res_unknown = matcher.match_batch([(0, query_unknown)], refs)
    assert res_unknown[0].status == "UNKNOWN"
    assert res_unknown[0].matched_student_id is None

    # Narrow margin ambiguity: two enrolled vectors both score ~0.707 (>= 0.50, margin < 0.05) -> UNCERTAIN
    query_tie = np.zeros(128, dtype=np.float32)
    query_tie[0] = 0.71
    query_tie[1] = 0.7042
    query_tie = query_tie / float(np.linalg.norm(query_tie))
    tie_refs = [
        EnrolledReference(student_id="SYNTH-001", embedding=basis_0),
        EnrolledReference(student_id="SYNTH-002", embedding=basis_1),
    ]
    res_tie = matcher.match_batch([(0, query_tie)], tie_refs)
    assert res_tie[0].status == "UNCERTAIN"
    assert res_tie[0].matched_student_id is None

    # Even with top_k=1, ambiguity margin against second candidate must still hold
    res_tie_top1 = matcher.match_batch([(0, query_tie)], tie_refs, top_k=1)
    assert res_tie_top1[0].status == "UNCERTAIN"
    assert res_tie_top1[0].matched_student_id is None
    assert len(res_tie_top1[0].candidates) == 1


def test_matching_prevents_duplicate_student_assignment_across_faces() -> None:
    matcher = FaceMatchingService(threshold_high=0.50, threshold_low=0.32, margin_min=0.05)

    ref_vec = np.zeros(128, dtype=np.float32)
    ref_vec[0] = 1.0
    refs = [EnrolledReference(student_id="SYNTH-DUPLICATE", embedding=ref_vec)]

    # Face 0 scores 0.90, Face 1 scores 0.80 against the SAME reference
    face_0 = np.zeros(128, dtype=np.float32)
    face_0[0] = 0.90
    face_0[2] = float(np.sqrt(1.0 - 0.90**2))

    face_1 = np.zeros(128, dtype=np.float32)
    face_1[0] = 0.80
    face_1[3] = float(np.sqrt(1.0 - 0.80**2))

    results = matcher.match_batch([(0, face_0), (1, face_1)], refs)
    assert len(results) == 2
    assert results[0].status == "MATCHED"
    assert results[0].matched_student_id == "SYNTH-DUPLICATE"
    assert results[0].duplicate_conflict is False

    assert results[1].status == "UNCERTAIN"
    assert results[1].matched_student_id is None
    assert results[1].duplicate_conflict is True
