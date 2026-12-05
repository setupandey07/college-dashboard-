from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np

from app.config.settings import Settings, get_settings
from app.services.engine_registry import build_engine_services
from app.services.face_alignment_service import FaceAlignmentService
from app.services.face_quality_service import FaceQualityService
from app.utils.visualization import render_group_analysis_debug_image
from tests.fixtures.synthetic_faces import (
    make_blank_image,
    make_synthetic_face_a,
    make_synthetic_group_grid,
)


def _add_sharp_texture(face_img: np.ndarray) -> np.ndarray:
    """Overlay crisp geometric edge detail outside landmarks to evaluate USABLE blur variance."""
    textured = face_img.copy()
    cv2.line(textured, (115, 190), (205, 190), (30, 30, 30), 2)
    cv2.circle(textured, (160, 120), 6, (25, 25, 25), 1)
    return textured


def test_face_quality_categories_usable_low_quality_and_unusable() -> None:
    aligner = FaceAlignmentService()
    quality = FaceQualityService(
        alignment_service=aligner,
        min_usable_face_px=28.0,
        min_low_face_px=16.0,
        min_usable_blur=35.0,
    )

    sharp_img = _add_sharp_texture(make_synthetic_face_a((320, 320)))
    valid_landmarks = [
        (132.0, 138.0),
        (188.0, 138.0),
        (160.0, 168.0),
        (140.0, 204.0),
        (180.0, 204.0),
    ]
    rep_usable, crop_usable = quality.assess_face(sharp_img, (90.0, 66.0, 140.0, 181.0), valid_landmarks)
    assert rep_usable.category == "USABLE"
    assert rep_usable.alignment_success is True
    assert rep_usable.guarantees_recognition_accuracy is False
    assert crop_usable is not None and crop_usable.shape == (112, 112, 3)

    # Heavily blurred image -> LOW_QUALITY (crop preserved, not silently dropped)
    blurry_img = cv2.GaussianBlur(sharp_img, (21, 21), 8.0)
    rep_low, crop_low = quality.assess_face(blurry_img, (90.0, 66.0, 140.0, 181.0), valid_landmarks)
    assert rep_low.category == "LOW_QUALITY"
    assert rep_low.alignment_success is True
    assert crop_low is not None
    assert any("sharpness" in reason.lower() for reason in rep_low.reasons)

    # Undersized face (< 16 px) + degenerate landmarks -> UNUSABLE with diagnostic reasons
    rep_unusable, crop_unusable = quality.assess_face(sharp_img, (90.0, 66.0, 12.0, 14.0), [(50.0, 50.0)] * 5)
    assert rep_unusable.category == "UNUSABLE"
    assert rep_unusable.landmarks_valid is False
    assert rep_unusable.alignment_success is False
    assert crop_unusable is None
    assert len(rep_unusable.reasons) >= 2


def test_group_photo_service_and_sanitized_visualization(tmp_path: Path) -> None:
    base = get_settings()
    settings = Settings(
        yunet_model_path=base.yunet_model_path,
        sface_model_path=base.sface_model_path,
        yunet_expected_sha256=base.yunet_expected_sha256,
        sface_expected_sha256=base.sface_expected_sha256,
        verify_model_checksums=True,
        detection_score_threshold=0.5,
        tile_width=400,
        tile_height=400,
        tile_overlap_ratio=0.25,
        test_enrollment_storage_dir=str(tmp_path / "enrollments"),
    )
    services = build_engine_services(settings)

    # Empty image handling
    blank_res = services.group_photo.analyze(make_blank_image())
    assert blank_res.unique_detected_faces == 0
    assert blank_res.faces == []

    # Multi-face grid overlapping tiles (3x2 grid on 720x480 with 400x400 overlapping tiles)
    grid_img, _ = make_synthetic_group_grid(6, cols=3, cell_width=240, cell_height=240)
    det_single = services.detection.detect_faces(grid_img, score_threshold=0.5)
    assert len(det_single.faces) == 6
    aligned_first = services.alignment.align_face(grid_img, det_single.faces[0].landmarks)
    vec_first = services.embedding.extract_embedding(aligned_first)
    services.test_enrollments.upsert("SYNTH-PII-HIDDEN", vec_first, label="Hidden Student Name")

    analysis = services.group_photo.analyze(grid_img, use_tiling=True)
    assert analysis.tile_count == 6  # 3x2 overlapping tiles on 720x480 with stride 300
    assert analysis.unique_detected_faces == 6
    assert analysis.total_detected_faces >= analysis.unique_detected_faces
    assert analysis.duplicate_detections_removed == (
        analysis.total_detected_faces - analysis.unique_detected_faces
    )

    debug_img = render_group_analysis_debug_image(grid_img, analysis)
    assert debug_img.shape == grid_img.shape
    assert not np.array_equal(debug_img, grid_img)
