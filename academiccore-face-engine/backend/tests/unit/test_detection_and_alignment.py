from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from app.config.settings import get_settings
from app.core.exceptions import AppError
from app.services.face_alignment_service import FaceAlignmentService
from app.services.face_detection_service import FaceDetectionService
from tests.fixtures.synthetic_faces import (
    make_blank_image,
    make_synthetic_face_a,
    make_synthetic_two_face_group,
)


def test_detection_raises_when_model_file_missing(tmp_path: Path) -> None:
    missing_model = tmp_path / "missing_yunet.onnx"
    detector = FaceDetectionService(model_path=missing_model, verify_checksum=True)
    with pytest.raises(AppError) as exc_info:
        detector.detect_faces(make_synthetic_face_a())
    assert exc_info.value.error_code == "MODEL_NOT_FOUND"
    assert exc_info.value.status_code == 503


def test_detection_raises_when_model_file_corrupt_or_bad_checksum(tmp_path: Path) -> None:
    bad_model = tmp_path / "corrupt_yunet.onnx"
    bad_model.write_bytes(b"X" * 4096)
    detector = FaceDetectionService(
        model_path=bad_model,
        expected_sha256="0" * 64,
        verify_checksum=True,
    )
    with pytest.raises(AppError) as exc_info:
        detector.detect_faces(make_synthetic_face_a())
    assert exc_info.value.error_code == "INVALID_MODEL_FILE"
    assert exc_info.value.status_code == 503


def test_single_face_detection_returns_bbox_and_five_landmarks() -> None:
    settings = get_settings()
    detector = FaceDetectionService(
        model_path=settings.yunet_model_path,
        expected_sha256=settings.yunet_expected_sha256,
        verify_checksum=True,
        score_threshold=0.6,
    )
    img = make_synthetic_face_a()
    result = detector.detect_faces(img)

    assert result.image_width == 320
    assert result.image_height == 320
    assert len(result.faces) == 1
    face = result.faces[0]
    assert face.face_index == 0
    assert 0.6 <= face.detector_score <= 1.0
    assert len(face.landmarks) == 5
    for lx, ly in face.landmarks:
        assert 0.0 <= lx <= 320.0
        assert 0.0 <= ly <= 320.0


def test_zero_face_blank_image_returns_empty_list() -> None:
    settings = get_settings()
    detector = FaceDetectionService(
        model_path=settings.yunet_model_path,
        expected_sha256=settings.yunet_expected_sha256,
        verify_checksum=True,
    )
    result = detector.detect_faces(make_blank_image())
    assert result.faces == []


def test_multi_face_detection_returns_both_synthetic_faces() -> None:
    settings = get_settings()
    detector = FaceDetectionService(
        model_path=settings.yunet_model_path,
        expected_sha256=settings.yunet_expected_sha256,
        verify_checksum=True,
        score_threshold=0.5,
    )
    result = detector.detect_faces(make_synthetic_two_face_group())
    assert len(result.faces) == 2


def test_alignment_produces_112x112_uint8_crop() -> None:
    settings = get_settings()
    detector = FaceDetectionService(
        model_path=settings.yunet_model_path,
        expected_sha256=settings.yunet_expected_sha256,
        verify_checksum=True,
    )
    aligner = FaceAlignmentService()
    img = make_synthetic_face_a()
    det = detector.detect_faces(img)
    assert len(det.faces) == 1

    aligned = aligner.align_face(img, det.faces[0].landmarks)
    assert aligned.shape == (112, 112, 3)
    assert aligned.dtype == np.uint8


def test_alignment_rejects_invalid_or_degenerate_landmarks() -> None:
    aligner = FaceAlignmentService()
    img = make_synthetic_face_a()

    # Wrong landmark shape
    with pytest.raises(AppError) as exc_shape:
        aligner.align_face(img, [(10.0, 20.0), (30.0, 40.0)])
    assert exc_shape.value.error_code == "INVALID_LANDMARKS"
    assert exc_shape.value.status_code == 422

    # Non-finite coordinates
    with pytest.raises(AppError) as exc_nan:
        aligner.align_face(img, [(float("nan"), 10.0)] * 5)
    assert exc_nan.value.error_code == "INVALID_LANDMARKS"

    # Degenerate collapsed points
    with pytest.raises(AppError) as exc_collapsed:
        aligner.align_face(img, [(50.0, 50.0)] * 5)
    assert exc_collapsed.value.error_code == "INVALID_LANDMARKS"
